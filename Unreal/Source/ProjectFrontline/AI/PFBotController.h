// PROJECT FRONTLINE - enemy AI controller.
//
// Perception is real (AI sight + hearing, FOV and line of sight), while the
// decision layer is a compact state machine that mirrors server/bots.js. A
// Behavior Tree can replace the state machine at any point by assigning
// BehaviorTreeAsset; the perception and team wiring stay identical.

#pragma once

#include "CoreMinimal.h"
#include "AIController.h"
#include "Core/PFTypes.h"
#include "PFBotController.generated.h"

class APFCharacter;
class UAIPerceptionComponent;
class UBehaviorTree;
class UBlackboardData;

UCLASS()
class PROJECTFRONTLINE_API APFBotController : public AAIController
{
	GENERATED_BODY()

public:
	APFBotController();

	virtual void OnPossess(APawn* InPawn) override;
	virtual void Tick(float DeltaSeconds) override;

	/** Team is assigned by the game mode before spawning the pawn. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Bot")
	EPFTeam BotTeam = EPFTeam::Varkaan;

	UPROPERTY(EditDefaultsOnly, Category = "Bot")
	TObjectPtr<UBehaviorTree> BehaviorTreeAsset;

	UPROPERTY(EditDefaultsOnly, Category = "Bot")
	TObjectPtr<UBlackboardData> BlackboardAsset;

	/** Difficulty: seconds to react, and the aim cone in degrees. */
	UPROPERTY(EditDefaultsOnly, Category = "Bot")
	float ReactionTime = 0.42f;

	UPROPERTY(EditDefaultsOnly, Category = "Bot")
	float AimErrorDegrees = 2.4f;

	UPROPERTY(EditDefaultsOnly, Category = "Bot")
	float EngageRange = 5500.f;

	UPROPERTY(EditDefaultsOnly, Category = "Bot")
	float FireToleranceDegrees = 3.5f;

	UPROPERTY(BlueprintReadOnly, Category = "Bot")
	EPFBotState BotState = EPFBotState::Patrol;

	/** Spawns a pawn of the given class, positions it at a team start and possesses it. */
	UFUNCTION(BlueprintCallable, Category = "Bot")
	void SpawnAndPossess(TSubclassOf<APFCharacter> CharacterClass);

	UFUNCTION(BlueprintCallable, Category = "Bot")
	void RespawnBot();

protected:
	UFUNCTION()
	void OnPerceptionUpdated(AActor* Actor, FAIStimulus Stimulus);

	void SetState(EPFBotState NewState);
	void UpdatePerceptionMemory(float DeltaSeconds);
	void TickPatrol(float DeltaSeconds);
	void TickEngage(float DeltaSeconds);
	void MoveToNextPatrolPoint();
	bool IsAimedAtTarget() const;
	void TryStartFire();
	void StopFire();

	APFCharacter* GetBotCharacter() const;

	UPROPERTY(VisibleAnywhere, Category = "Bot")
	TObjectPtr<UAIPerceptionComponent> BotPerception;

	UPROPERTY()
	TObjectPtr<AActor> TargetActor;

	FVector LastKnownTargetLocation = FVector::ZeroVector;
	float ReactionRemaining = 0.f;
	float NextPatrolTime = 0.f;
	float MemoryUntil = 0.f;
	bool bFiring = false;
	TSubclassOf<APFCharacter> CachedCharacterClass;
};
