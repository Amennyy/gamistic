// PROJECT FRONTLINE - replicated match state for the HUD.

#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameStateBase.h"
#include "Core/PFTypes.h"
#include "PFGameState.generated.h"

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FPFOnMatchStateChanged, EPFMatchState, NewState);

UCLASS()
class PROJECTFRONTLINE_API APFGameState : public AGameStateBase
{
	GENERATED_BODY()

public:
	APFGameState();

	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;

	UPROPERTY(ReplicatedUsing = OnRep_MatchState, BlueprintReadOnly, Category = "Match")
	EPFMatchState MatchState = EPFMatchState::Warmup;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Match")
	int32 HaldenScore = 0;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Match")
	int32 VarkaanScore = 0;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Match")
	float MatchTimeLeft = 0.f;

	UPROPERTY(Replicated, BlueprintReadOnly, Category = "Match")
	int32 ScoreLimit = 30;

	UPROPERTY(BlueprintAssignable, Category = "Match")
	FPFOnMatchStateChanged OnMatchStateChanged;

	UFUNCTION(BlueprintPure, Category = "Match")
	int32 GetScoreFor(EPFTeam Team) const;

	UFUNCTION(BlueprintPure, Category = "Match")
	FText GetTimeLeftText() const;

	UFUNCTION()
	void OnRep_MatchState();

	/* Server-side helpers. */
	void AddScore(EPFTeam Team, int32 Amount);
	void SetScores(int32 InHalden, int32 InVarkaan);
};
