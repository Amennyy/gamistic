// PROJECT FRONTLINE - local player controller (Enhanced Input + HUD bridge).

#pragma once

#include "CoreMinimal.h"
#include "GameFramework/PlayerController.h"
#include "Core/PFTypes.h"
#include "PFPlayerController.generated.h"

class APFCharacter;
class UInputAction;
class UInputMappingContext;
struct FInputActionValue;

UCLASS()
class PROJECTFRONTLINE_API APFPlayerController : public APlayerController
{
	GENERATED_BODY()

public:
	APFPlayerController();

	virtual void BeginPlay() override;
	virtual void SetupInputComponent() override;
	virtual void OnPossess(APawn* InPawn) override;

	UFUNCTION(BlueprintPure, Category = "Frontline")
	APFCharacter* GetPFCharacter() const;

	/* ------------------------------ death / respawn ------------------------ */
	UFUNCTION(Client, Reliable)
	void ClientNotifyDeath(AController* Killer);

	UFUNCTION(Server, Reliable)
	void ServerRequestRespawn();

	UFUNCTION(Client, Reliable)
	void ClientNotifyMatchResult(EPFTeam WinningTeam, int32 HaldenScore, int32 VarkaanScore);

	UFUNCTION(BlueprintImplementableEvent, Category = "Frontline|HUD")
	void BP_OnLocalDeath(AController* Killer);

	UFUNCTION(BlueprintImplementableEvent, Category = "Frontline|HUD")
	void BP_OnMatchResult(EPFTeam WinningTeam, int32 HaldenScore, int32 VarkaanScore);

	UFUNCTION(BlueprintImplementableEvent, Category = "Frontline|HUD")
	void BP_OnScoreboardToggled(bool bVisible);

	UPROPERTY(BlueprintReadOnly, Category = "Frontline|HUD")
	bool bScoreboardVisible = false;

	/* -------------------------------- input -------------------------------- */
	UPROPERTY(EditDefaultsOnly, Category = "Input")
	TObjectPtr<UInputMappingContext> DefaultMappingContext;

	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> MoveAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> LookAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> JumpAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> CrouchAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> SprintAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> FireAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> AimAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> ReloadAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> SlotOneAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> SlotTwoAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> SlotThreeAction;
	UPROPERTY(EditDefaultsOnly, Category = "Input") TObjectPtr<UInputAction> ScoreboardAction;

	/** Mobile: a widget drives these instead of an InputAction. */
	UFUNCTION(BlueprintCallable, Category = "Input")
	void SetVirtualMove(const FVector2D& Axis);

	UFUNCTION(BlueprintCallable, Category = "Input")
	void SetVirtualLook(const FVector2D& Axis);

protected:
	void Input_Move(const FInputActionValue& Value);
	void Input_Look(const FInputActionValue& Value);
	void Input_JumpStarted();
	void Input_JumpCompleted();
	void Input_CrouchStarted();
	void Input_SprintStarted();
	void Input_SprintCompleted();
	void Input_FireStarted();
	void Input_FireCompleted();
	void Input_AimStarted();
	void Input_AimCompleted();
	void Input_Reload();
	void Input_SlotOne();
	void Input_SlotTwo();
	void Input_SlotThree();
	void Input_ScoreboardStarted();
	void Input_ScoreboardCompleted();

	UFUNCTION(Server, Reliable)
	void ServerSetCallsign(const FString& Callsign);

	FVector2D VirtualMoveAxis = FVector2D::ZeroVector;
	FVector2D VirtualLookAxis = FVector2D::ZeroVector;
};
